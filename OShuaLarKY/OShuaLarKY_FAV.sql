CREATE TABLE `OShuaLarKY_FAV` (
  `userid` BIGINT UNSIGNED NOT NULL,
  `key` VARCHAR(255) NOT NULL,
  `value` JSON NOT NULL,
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`userid`, `key`),
  KEY `idx_OShuaLarKY_FAV_updatedAt` (`userid`, `updatedAt`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;