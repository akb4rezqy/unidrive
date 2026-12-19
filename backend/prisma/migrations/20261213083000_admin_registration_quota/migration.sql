ALTER TABLE `users` ADD COLUMN `storage_quota_bytes` BIGINT NULL;
CREATE TABLE `app_settings` (`key` VARCHAR(191) NOT NULL, `value` TEXT NOT NULL, `updated_at` DATETIME(3) NOT NULL, PRIMARY KEY (`key`)) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
