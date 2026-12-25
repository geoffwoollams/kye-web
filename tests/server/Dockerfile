FROM php:8.5-fpm
RUN docker-php-ext-install pdo_mysql \
 && cp "$PHP_INI_DIR/php.ini-production" "$PHP_INI_DIR/php.ini" \
 && printf '%s\n' '[www]' 'pm = static' 'pm.max_children = 24' 'access.log = /dev/null' \
    'php_admin_value[error_log] = /log/php.log' > /usr/local/etc/php-fpm.d/zzz-test.conf
