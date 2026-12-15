# Build context: extracted Ubuntu 24.04 nginx and nginx-common packages only.
FROM mcr.microsoft.com/playwright:v1.65.2-noble
COPY usr/sbin/nginx /usr/sbin/nginx
COPY etc/nginx/mime.types /etc/nginx/mime.types
RUN mkdir -p /var/log/nginx /var/lib/nginx && ln -s /dev/stderr /var/log/nginx/error.log && nginx -v
