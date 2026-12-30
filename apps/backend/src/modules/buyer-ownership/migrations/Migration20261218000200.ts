import { MedusaError } from '@medusajs/framework/utils'
import { Migration } from '@medusajs/framework/mikro-orm/migrations'
import { expectedDatabase } from '../target'

export class Migration20261218000200 extends Migration {
  override async up() {
    const facts = expectedDatabase(process.env)
    if (!facts) throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'Cart transfer migration requires the verified database target')
    this.addSql(`do $$ begin
      if current_database() <> '${facts.name}'
        or current_setting('merqloom.c1_buyer_binding', true) is distinct from '${facts.marker}' then
        raise exception 'Cart transfer migration requires the verified database target';
      end if;
    end $$`)
    this.addSql(`create table "guest_transfer_intent" (
      "id" text primary key,
      "binding_id" text not null references "buyer_binding" ("id"),
      "store_id" text not null,
      "cart_id" text not null unique,
      "channel_id" text not null,
      "region_id" text not null,
      "currency" text not null,
      "customer_id" text not null,
      "session_ref" text not null,
      "line_digest" text not null,
      "execution_digest" text not null,
      "expires_at" timestamptz not null,
      "admitted_at" timestamptz,
      "completed_at" timestamptz,
      "refreshed_at" timestamptz,
      "terms_digest" text,
      "unresolved_at" timestamptz,
      "unresolved_reason" text,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      unique ("store_id", "binding_id")
    )`)
  }

  override async down() {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'Preserve transfer intents when disabling the proof')
  }
}
