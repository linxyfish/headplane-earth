CREATE TABLE `notification_destinations` (
  `id` text PRIMARY KEY NOT NULL,
  `name` text NOT NULL,
  `type` text NOT NULL,
  `enabled` integer DEFAULT true NOT NULL,
  `settings` text NOT NULL,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `notification_templates` (
  `id` text PRIMARY KEY NOT NULL,
  `name` text NOT NULL,
  `event` text NOT NULL,
  `title` text NOT NULL,
  `body` text NOT NULL,
  `enabled` integer DEFAULT true NOT NULL,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL
);
