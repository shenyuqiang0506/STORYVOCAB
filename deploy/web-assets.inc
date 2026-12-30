location ~ ^/admin(?:/|\.html)?$ {
    add_header Cache-Control "no-store" always;
    add_header X-Robots-Tag "noindex, nofollow" always;
    try_files /admin.html =404;
}

location /assets/ {
    root /var/lib/storyvocab-web;
    try_files /current$uri /previous$uri /older$uri =404;
    add_header Cache-Control $web_asset_cache always;
    access_log /dev/stdout web_asset;
    gzip on;
    gzip_min_length 1024;
    gzip_comp_level 5;
    gzip_types text/css application/javascript text/javascript image/svg+xml application/manifest+json;
    gzip_vary on;
    gzip_proxied any;
}

location ~ ^/(favicon\.ico|favicon-32\.png|apple-touch-icon\.png|icon-192\.png|icon-512\.png|icon\.svg|icon-maskable\.svg|manifest\.webmanifest)$ {
    add_header Cache-Control $web_icon_cache always;
    gzip on;
    gzip_min_length 512;
    gzip_types image/svg+xml application/manifest+json image/x-icon;
    gzip_vary on;
}

location ~ ^/_load/(script|style|session)-(retry|failed|slow|recovered)$ {
    access_log /dev/stdout web_load;
    add_header Cache-Control no-store always;
    return 204;
}

location /_load/ {
    access_log off;
    add_header Cache-Control no-store always;
    return 404;
}
