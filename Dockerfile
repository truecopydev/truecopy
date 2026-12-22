# The MCP server in a container, for a catalogue or a host that runs its servers
# that way. It opens what is mounted under /documents and nothing else:
#
#     docker build -t truecopy-mcp .
#     docker run -i --rm --network none -v "$PWD:/documents:ro" truecopy-mcp
#
# A path is then the one inside the container: /documents/report.pdf, or
# report.pdf alone, since the server starts there.
FROM node:24-alpine AS build
WORKDIR /build
COPY package.json package-lock.json tsconfig.json tsconfig.build.json ./
RUN npm ci --ignore-scripts
COPY src src
RUN npm run build && mkdir -p engine/node_modules && cp -r node_modules/pdfjs-dist engine/node_modules/

FROM node:24-alpine
WORKDIR /app
COPY --from=build /build/dist dist
COPY --from=build /build/engine/node_modules node_modules
COPY bin bin
COPY package.json LICENSE ./
ENV TRUECOPY_MCP_ROOT=/documents
WORKDIR /documents
USER node
ENTRYPOINT ["node", "/app/bin/truecopy-mcp.mjs"]
