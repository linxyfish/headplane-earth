CREATE TABLE `derp_deployments` (
	`id` text PRIMARY KEY,
	`region` integer NOT NULL,
	`hostname` text NOT NULL,
	`port` integer NOT NULL,
	`stun_port` integer NOT NULL,
	`token_hash` text UNIQUE,
	`expires` integer,
	`stage` integer DEFAULT 0 NOT NULL,
	`failed` integer DEFAULT false NOT NULL,
	`updated` integer NOT NULL,
	`checked` integer,
	`result` text
);
