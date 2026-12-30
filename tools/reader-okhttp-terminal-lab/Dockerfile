FROM python:3.12-slim-bookworm@sha256:139b4d7d7a59d354cc889099e972f4b3e1652b71ee03209024e74c76660d8ac7
COPY --chown=0:0 runtime.jar agent.jar run.py broker-test /opt/fixture/
COPY --chown=0:0 jre /opt/fixture/jre
COPY --chown=0:0 certs /opt/fixture/certs
USER 10001:10001
ENTRYPOINT ["python3","/opt/fixture/run.py"]
