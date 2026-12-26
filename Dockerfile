#Nginx docker image
FROM nginx:1.27-alpine
LABEL Image_Name="nginx-alpine-image"
RUN rm -rf /usr/share/nginx/html/*
COPY ./public/ /usr/share/nginx/html/
COPY ./nginx/default.conf /etc/nginx/conf.d/default.conf
RUN mkdir -vp /var/www/uploads
ENV CONTAINER_NAME="nginx-frontend" \
    UPLOADS_DIR="/var/www/uploads" \
    PORT="80"
EXPOSE 80
