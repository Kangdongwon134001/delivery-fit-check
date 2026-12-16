FROM python:3.12-slim
WORKDIR /app
COPY work24-server.py .
USER 65534:65534
EXPOSE 8765
CMD ["python", "-u", "work24-server.py"]
