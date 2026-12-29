import { MedusaError } from '@medusajs/framework/utils'
import { Migration } from '@medusajs/framework/mikro-orm/migrations'

const disposable = ['c1_buyer_binding_fresh', 'c1_buyer_binding_upgrade']

// C1-EDIT-1 · proof-only owner edit schema. Runs only when the buyer-owner-edit module is registered (both proofs and the edit
// switch) and only on the marked disposable database: exact name, equal to DATABASE_URL and MERQLOOM_C1_BINDING_DATABASE_URL, and
// the marker set on the database itself (pg_db_role_setting), never a session override. Anything else refuses; nothing is a
// recorded no-op.
export class Migration20261229000100 extends Migration {
  override async up() {
    const target = URL.parse(process.env.DATABASE_URL ?? '')?.pathname.slice(1) ?? ''
    if (!disposable.includes(target) || process.env.MERQLOOM_C1_BINDING_DATABASE_URL !== process.env.DATABASE_URL ||
      process.env.MERQLOOM_C1_CART_TRANSFER_PROOF !== 'yes' || process.env.MERQLOOM_C1_OWNER_EDIT_PROOF !== 'yes') {
      throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'Owner edit migration requires the verified disposable database')
    }
    this.addSql(`do $$ begin
      if current_database() <> '${target}' or not exists (
        select 1 from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase
        where d.datname = current_database() and s.setrole = 0 and 'merqloom.c1_buyer_binding=enabled' = any (s.setconfig)) then
        raise exception 'Owner edit migration requires the verified disposable database';
      end if;
    end $$`)
    this.addSql(`create table "buyer_owner_edit_lease" (
      "id" text primary key check ("id" ~ '^[a-f0-9]{64}$'),
      "binding_id" text not null references "buyer_binding" ("id"),
      "cart_id" text not null,
      "session_digest" text not null check ("session_digest" ~ '^[a-f0-9]{64}$'),
      "line_id" text,
      "shown" integer check ("shown" > 0),
      "quantity" integer check ("quantity" between 1 and 999),
      "revision" bigint check ("revision" >= 0),
      "generation" bigint,
      "expires_at" timestamptz not null,
      "used_at" timestamptz,
      "cancelled_at" timestamptz,
      "reason" text check ("reason" in ('stock', 'stale', 'unavailable', 'cart', 'busy', 'replay', 'unconfirmed', 'expired')),
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      check ("used_at" is null or "cancelled_at" is null),
      check (("line_id" is null) = ("shown" is null) and ("line_id" is null) = ("quantity" is null) and
        ("line_id" is null) = ("revision" is null)),
      check ("line_id" is not null or "cancelled_at" is not null),
      check ("used_at" is null or "generation" is not null)
    )`)
    this.addSql(`create index "buyer_owner_edit_lease_open_cart" on "buyer_owner_edit_lease" ("cart_id")
      where "used_at" is null and "cancelled_at" is null`)
    this.addSql(`create index "buyer_owner_edit_lease_open_expiry" on "buyer_owner_edit_lease" ("expires_at", "id")
      where "used_at" is null and "cancelled_at" is null`)
    this.addSql(`create table "buyer_cart_totals" (
      "cart_id" text primary key,
      "generation" bigint not null default 0 check ("generation" >= 0),
      "pending_generation" bigint check ("pending_generation" is null or "pending_generation" = "generation"),
      "pending_since" timestamptz,
      "cleared_at" timestamptz,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz
    )`)
    // The fence: a line UPDATE carrying the reserved key must consume a matching, live grant in this very transaction (the key
    // is stripped); an INSERT carrying it is refused; on an owner-edited cart no other UPDATE may change a quantity (Medusa's
    // id-less compensation included). Messages are fixed; no value is ever part of one.
    this.addSql(`create function "merqloom_owner_edit_fence"() returns trigger language plpgsql as $fence$
    declare
      grant_id text;
      lease "buyer_owner_edit_lease"%rowtype;
      next_generation bigint;
      keyed boolean := new."metadata" is not null and jsonb_typeof(new."metadata") = 'object' and
        new."metadata" ? 'merqloom_owner_edit';
    begin
      if tg_op = 'INSERT' then
        if keyed then raise exception using errcode = 'P0001', message = 'merqloom owner edit refused: reserved'; end if;
        return new;
      end if;
      if keyed then
        grant_id := new."metadata" ->> 'merqloom_owner_edit';
        select * into lease from "buyer_owner_edit_lease" where "id" = grant_id for update;
        if not found or lease."used_at" is not null or lease."cancelled_at" is not null or lease."line_id" is null or
          lease."expires_at" <= clock_timestamp() or lease."cart_id" is distinct from new."cart_id" or
          lease."line_id" is distinct from new."id" or old."id" is distinct from new."id" or
          old."cart_id" is distinct from new."cart_id" or old."deleted_at" is not null or new."deleted_at" is not null or
          old."quantity" is distinct from lease."shown" or new."quantity" is distinct from lease."quantity" then
          raise exception using errcode = 'P0001', message = 'merqloom owner edit refused: grant';
        end if;
        insert into "buyer_cart_totals" as t ("cart_id", "generation", "pending_generation", "pending_since")
          values (new."cart_id", 1, 1, now())
          on conflict ("cart_id") do update set "generation" = t."generation" + 1, "pending_generation" = t."generation" + 1,
            "pending_since" = now(), "cleared_at" = null, "updated_at" = now()
          returning "generation" into next_generation;
        if next_generation - 1 is distinct from lease."revision" then
          raise exception using errcode = 'P0001', message = 'merqloom owner edit refused: stale';
        end if;
        update "buyer_owner_edit_lease" set "used_at" = now(), "generation" = next_generation, "updated_at" = now()
          where "id" = grant_id;
        new."metadata" := new."metadata" - 'merqloom_owner_edit';
        return new;
      end if;
      if new."quantity" is distinct from old."quantity" and
        exists (select 1 from "buyer_cart_totals" where "cart_id" = old."cart_id") then
        raise exception using errcode = 'P0001', message = 'merqloom owner edit refused: protected';
      end if;
      return new;
    end $fence$`)
    this.addSql(`create trigger "merqloom_owner_edit_fence" before insert or update on "cart_line_item"
      for each row execute function "merqloom_owner_edit_fence"()`)
    // F7.6b: a writer that consumed its grant cannot commit after the grant expired.
    this.addSql(`create function "merqloom_owner_edit_commit"() returns trigger language plpgsql as $commit$
    begin
      if new."expires_at" <= clock_timestamp() then
        raise exception using errcode = 'P0001', message = 'merqloom owner edit refused: expired';
      end if;
      return null;
    end $commit$`)
    this.addSql(`create constraint trigger "merqloom_owner_edit_commit" after update on "buyer_owner_edit_lease"
      deferrable initially deferred for each row when (old."used_at" is null and new."used_at" is not null)
      execute function "merqloom_owner_edit_commit"()`)
  }

  override async down() {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'Preserve owner edit state when disabling the proof')
  }
}
