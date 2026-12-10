import { Migration } from '@medusajs/framework/mikro-orm/migrations'

export class Migration20261210000100 extends Migration {
  override async up() {
    this.addSql(`create table "merchant_applicant" (
      "id" text primary key, "auth_identity_id" text not null unique,
      "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz null
    )`)
  }
  override async down() { this.addSql('drop table "merchant_applicant"') }
}
