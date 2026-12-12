import { Migration } from '@medusajs/framework/mikro-orm/migrations'

export class Migration20261212000100 extends Migration {
  override async up() {
    this.addSql(`create table "merchant_activation" (
      "slot" smallint primary key default 1 check ("slot" = 1),
      "applicant_id" text not null references "merchant_applicant" ("id"),
      "store_id" text not null,
      "owner_id" text not null,
      "name" text,
      "revision" integer not null default 0 check ("revision" >= 0),
      "assigned_at" timestamptz not null default now(),
      "revoked_at" timestamptz
    )`)
  }

  override async down() { this.addSql('drop table "merchant_activation"') }
}
