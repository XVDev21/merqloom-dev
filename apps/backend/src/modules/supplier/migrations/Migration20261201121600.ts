import { Migration } from '@medusajs/framework/mikro-orm/migrations'

export class Migration20261201121600 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`create table "supplier_proof_operation" (
      "supplier_id" text primary key references "supplier" ("id") on update cascade,
      "id" uuid not null unique,
      "kind" text not null check ("kind" in ('checkout', 'import', 'reconcile')),
      "target" text not null,
      "started_at" timestamptz not null default now()
    );`)
  }

  override async down(): Promise<void> {
    this.addSql('drop table "supplier_proof_operation";')
  }
}
