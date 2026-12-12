FROM httpd:2.4
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/* \
    && openssl req -x509 -nodes -newkey rsa:2048 -days 365 -subj /CN=127.0.0.1 \
       -addext 'subjectAltName=IP:127.0.0.1,DNS:apache' -keyout /usr/local/apache2/conf/lab.key -out /usr/local/apache2/conf/lab.crt
COPY apache.conf /usr/local/apache2/conf/httpd.conf
