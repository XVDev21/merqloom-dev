import { MedusaError } from '@medusajs/framework/utils'
import { Migration } from '@medusajs/framework/mikro-orm/migrations'
import { expectedDatabase } from '../target'

export class Migration20261218000100 extends Migration {
  override async up() {
    const facts = expectedDatabase(process.env)
    if (!facts) throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'Buyer binding migration requires the verified database target')
    this.addSql(`do $$ begin
      if current_database() <> '${facts.name}'
        or current_setting('merqloom.c1_buyer_binding', true) is distinct from '${facts.marker}' then
        raise exception 'Buyer binding migration requires the verified database target';
      end if;
    end $$`)
    this.addSql(`create table "buyer_binding" (
      "id" text primary key,
      "store_id" text not null,
      "issuer" text not null,
      "subject" text not null,
      "contact_digest" text not null,
      "customer_id" text,
      "revoked_at" timestamptz,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      unique ("store_id", "issuer", "subject"),
      unique ("store_id", "customer_id")
    )`)
    this.addSql(`create table "buyer_binding_nonce" (
      "nonce" text primary key,
      "expires_at" timestamptz not null
    )`)
  }

  override async down() {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'Preserve buyer binding and replay state when disabling the proof')
  }
}
