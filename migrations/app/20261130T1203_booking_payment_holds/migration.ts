#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/013a754e6031c41d6d20cac47bf1a1fdffd0675bc574aaccff6fb651366b5d03/contract';
import endContract from '../../snapshots/013a754e6031c41d6d20cac47bf1a1fdffd0675bc574aaccff6fb651366b5d03/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/5b08d26d1c34c94520e62ab6f00568ac311636c8be318b5d4b68ee0036c4847d/contract';
import startContract from '../../snapshots/5b08d26d1c34c94520e62ab6f00568ac311636c8be318b5d4b68ee0036c4847d/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'BookingStatus',
        value: 'pending_payment',
      }),
      this.addNativeEnumValue({ schema: 'public', typeName: 'BookingStatus', value: 'expired' }),
      this.dropIndex({
        schema: 'public',
        table: 'Booking',
        index: 'Booking_venueId_date_startTime_key',
      }),
      this.addColumn({
        schema: 'public',
        table: 'Booking',
        column: col('activeSlotKey', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Booking',
        column: col('currency', 'text', {
          notNull: true,
          default: lit('EGP'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Booking',
        column: col('holdExpiresAt', 'timestamp(3)', {
          codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Booking',
        column: col('paymentRecipientNameSnapshot', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Booking',
        column: col('paymentRecipientSnapshot', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Booking',
        column: col('serviceFeeCents', 'int4', {
          notNull: true,
          default: lit(0),
          codecRef: { codecId: 'pg/int4@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Booking',
        column: col('totalAmountCents', 'int4', {
          notNull: true,
          default: lit(0),
          codecRef: { codecId: 'pg/int4@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Booking',
        column: col('venueFeeCents', 'int4', {
          notNull: true,
          default: lit(0),
          codecRef: { codecId: 'pg/int4@1' },
        }),
      }),
      this.dropNotNull({ schema: 'public', table: 'Booking', column: 'receiptPublicId' }),
      this.dropNotNull({ schema: 'public', table: 'Booking', column: 'receiptUrl' }),
      this.createIndex({
        schema: 'public',
        table: 'Booking',
        index: 'Booking_activeSlotKey_key',
        columns: ['activeSlotKey'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'Booking',
        index: 'Booking_venueId_date_startTime_idx',
        columns: ['venueId', 'date', 'startTime'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
