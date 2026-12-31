FROM pgvector/pgvector:0.8.7-pg17
RUN apt-get update -q && apt-get install -y -q --no-install-recommends age curl ca-certificates && \
    rm -rf /var/lib/apt/lists/* && mkdir -p /artifacts && chown 1000:1000 /artifacts
COPY archive.sh /usr/local/bin/archive
COPY native-s3.sh /usr/local/bin/native-s3.sh
USER 1000:1000
ENTRYPOINT ["bash", "/usr/local/bin/archive"]
