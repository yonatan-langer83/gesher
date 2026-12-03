# Hugging Face Space: the Gesher web demo (virtual home + remote MCP endpoint).
# Installs the published npm package, so the Space always runs a released, tested version.
FROM node:22-slim
ARG GESHER_VERSION=0.5.0
RUN npm install -g "gesher@${GESHER_VERSION}" && npm cache clean --force
# Hugging Face runs Spaces as user 1000.
USER 1000
ENV PORT=7860
EXPOSE 7860
CMD ["gesher", "demo", "--http", "7860"]
