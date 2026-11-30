#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/187a7ef4df646a8d7dbb49be0320800e7c6b345996351a82339852f4465fd128/contract';
import startContract from '../../snapshots/187a7ef4df646a8d7dbb49be0320800e7c6b345996351a82339852f4465fd128/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/5b08d26d1c34c94520e62ab6f00568ac311636c8be318b5d4b68ee0036c4847d/contract';
import endContract from '../../snapshots/5b08d26d1c34c94520e62ab6f00568ac311636c8be318b5d4b68ee0036c4847d/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  col,
  fn,
  lit,
  primaryKey,
  sql,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'Complaint',
        columns: [
          col('category', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('description', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('resolution', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('resolvedAt', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('resolvedById', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('status', 'text', {
            notNull: true,
            default: lit('open'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('title', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'PlatformSetting',
        columns: [
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('key', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamp(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('updatedBy', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('value', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'SportCategoryRecord',
        columns: [
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('description', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('isActive', 'bool', {
            notNull: true,
            default: lit(true),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('name', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('normalizedName', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('slug', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamp(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addColumn({
        schema: 'public',
        table: 'User',
        column: col('ownerVerificationReason', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'User',
        column: col('ownerVerificationStatus', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'User',
        column: col('ownerVerifiedAt', 'timestamp(3)', {
          codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'User',
        column: col('ownerVerifiedById', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Venue',
        column: col('reviewedAt', 'timestamp(3)', {
          codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Venue',
        column: col('reviewedById', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.alterColumnType({
        schema: 'public',
        table: 'Venue',
        column: 'sportCategory',
        type: 'text',
        using: sql`"sportCategory"::text`,
      }),
      this.createIndex({
        schema: 'public',
        table: 'Complaint',
        index: 'Complaint_status_category_createdAt_idx',
        columns: ['status', 'category', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'PlatformSetting',
        index: 'PlatformSetting_key_key',
        columns: ['key'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'PlatformSetting',
        index: 'PlatformSetting_updatedBy_idx',
        columns: ['updatedBy'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'SportCategoryRecord',
        index: 'SportCategoryRecord_isActive_name_idx',
        columns: ['isActive', 'name'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'SportCategoryRecord',
        index: 'SportCategoryRecord_normalizedName_key',
        columns: ['normalizedName'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'SportCategoryRecord',
        index: 'SportCategoryRecord_slug_key',
        columns: ['slug'],
        extras: { unique: true },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Complaint',
        foreignKey: {
          name: 'Complaint_resolvedById_fkey',
          columns: ['resolvedById'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
