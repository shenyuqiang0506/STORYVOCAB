location /assets/ {
    root /var/lib/storyvocab-web;
    try_files /current$uri /previous$uri /older$uri =404;
    add_header Cache-Control $web_asset_cache always;
    access_log /dev/stdout web_asset;
    gzip on;
    gzip_min_length 1024;
    gzip_comp_level 5;
    gzip_types text/css application/javascript text/javascript;
    gzip_vary on;
    gzip_proxied any;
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
