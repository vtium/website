FROM nginx:1.30-alpine@sha256:f0727776f9401cbf050049551a438f4a5343b007220b14c9432af54a0bb9a849
ENV NGINX_ENVSUBST_FILTER="^PORT$" PORT=8080 NGINX_ENVSUBST_OUTPUT_DIR=/tmp
COPY nginx/nginx.conf /etc/nginx/nginx.conf
COPY nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY target/public/ /srv/
USER nginx
EXPOSE 8080
