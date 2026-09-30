import { integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
export const settings = sqliteTable('settings',{id:integer('id').primaryKey(),json:text('json').notNull(),revision:integer('revision').notNull().default(1)});
export const admin = sqliteTable('admin',{id:integer('id').primaryKey(),userId:text('user_id').notNull()});
export const bookings = sqliteTable('bookings',{id:text('id').primaryKey(),date:text('date').notNull(),start:integer('start').notNull(),end:integer('end').notNull(),userId:text('user_id').notNull(),name:text('name').notNull(),room:text('room').notNull(),createdAt:text('created_at').notNull()},t=>[uniqueIndex('booking_slot').on(t.date,t.start),uniqueIndex('booking_user_day').on(t.date,t.userId)]);
