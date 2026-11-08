CREATE TABLE IF NOT EXISTS `delegated_admins` (
 `user_id` text PRIMARY KEY NOT NULL,
 `created_by` text NOT NULL,
 `created_at` text NOT NULL
);
