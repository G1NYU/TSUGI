FROM python:3.12-slim-bookworm@sha256:139b4d7d7a59d354cc889099e972f4b3e1652b71ee03209024e74c76660d8ac7
COPY --chown=0:0 . /opt/fixture/
USER 10001:10001
WORKDIR /tmp
ENTRYPOINT ["python","-I","/opt/fixture/harness.py"]
