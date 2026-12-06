CREATE TABLE `tag_types` (
	`group_id` text NOT NULL,
	`id` text NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`hue` integer NOT NULL,
	`position` integer NOT NULL,
	`deleted` integer DEFAULT false NOT NULL,
	PRIMARY KEY(`group_id`, `id`),
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tag_types_names` ON `tag_types` (`group_id`,`name_key`) WHERE "tag_types"."deleted" = 0;--> statement-breakpoint
CREATE TABLE `tags` (
	`group_id` text NOT NULL,
	`id` text NOT NULL,
	`type_id` text NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`keywords` text NOT NULL,
	`archived` integer DEFAULT false NOT NULL,
	`deleted` integer DEFAULT false NOT NULL,
	PRIMARY KEY(`group_id`, `id`),
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tags_names` ON `tags` (`group_id`,`type_id`,`name_key`) WHERE "tags"."deleted" = 0;