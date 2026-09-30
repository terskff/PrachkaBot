CREATE TABLE `admin` (
	`id` integer PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `bookings` (
	`id` text PRIMARY KEY NOT NULL,
	`date` text NOT NULL,
	`start` integer NOT NULL,
	`end` integer NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`room` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `booking_slot` ON `bookings` (`date`,`start`);--> statement-breakpoint
CREATE UNIQUE INDEX `booking_user_day` ON `bookings` (`date`,`user_id`);--> statement-breakpoint
CREATE TABLE `settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`json` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL
);
