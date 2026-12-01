# E2B template for the Orthex live web demo. Build: see README.md in this folder.
FROM e2bdev/code-interpreter:latest

# orthex-code must be a release that has the hidden `remote-serve` command (0.2.0 or later).
ARG ORTHEX_VERSION=0.2.0
RUN npm install -g orthex-code@${ORTHEX_VERSION} && orthex --version

COPY sample-project /home/user/project
RUN chown -R user:user /home/user/project
