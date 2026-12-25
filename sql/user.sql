-- The database and the game's own user, as an administrator:  mariadb < user.sql
-- Put a password of your own here first, the same one as in config.php.

CREATE DATABASE IF NOT EXISTS kye CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'kye'@'localhost' IDENTIFIED BY 'CHANGE-THIS-PASSWORD';
GRANT SELECT, INSERT, UPDATE, DELETE ON kye.* TO 'kye'@'localhost';
