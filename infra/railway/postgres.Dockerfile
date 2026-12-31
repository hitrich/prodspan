FROM pgvector/pgvector:0.8.7-pg17
CMD ["postgres","-c","shared_buffers=256MB","-c","work_mem=4MB","-c","max_connections=75"]
