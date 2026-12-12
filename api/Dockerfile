# Stage 1: fetch the IIT signature library and the trusted КНЕДП list (see docs/kep-verification.md).
# The vendor code is not stored in the repository; the archive is pinned by SHA-256.
FROM node:22-alpine AS iit
RUN apk add --no-cache curl unzip
ARG IIT_JS_URL=https://iit.com.ua/download/EUSignCP-JS-20260707.zip
ARG IIT_JS_SHA256=3e3607b645cd00e7ccc941af48b72c6af0fc97f48168d0a8cb459a00840bd8a2
ARG IIT_CA_CERTS_URL=https://iit.com.ua/download/productfiles/CACertificates.p7b
ARG IIT_CAS_URL=https://iit.com.ua/download/productfiles/CAs.json
RUN set -eu; \
    curl -fsSL --retry 3 -o /tmp/iit.zip "$IIT_JS_URL"; \
    echo "$IIT_JS_SHA256  /tmp/iit.zip" | sha256sum -c -; \
    unzip -q /tmp/iit.zip 'Modules/euscpt.js' 'Modules/euscpm.js' 'Modules/euscp.ex.js' 'Usage/NodeJS/data/*' -d /tmp/iit; \
    mkdir -p /out/lib /out/data /out/data-test; \
    # Use the extended build (euscp.ex.js) so ASiC-S / ASiC-E (CAdES & XAdES) work alongside CAdES.
    cp /tmp/iit/Modules/euscpt.js /tmp/iit/Modules/euscpm.js /out/lib/; \
    cp /tmp/iit/Modules/euscp.ex.js /out/lib/euscp.js; \
    cp /tmp/iit/Usage/NodeJS/data/CAs.Test.json /out/data-test/CAs.json; \
    cp /tmp/iit/Usage/NodeJS/data/CACertificates.Test.p7b /out/data-test/CACertificates.p7b; \
    curl -fsSL --retry 3 -o /out/data/CACertificates.p7b "$IIT_CA_CERTS_URL"; \
    curl -fsSL --retry 3 -o /out/data/CAs.json "$IIT_CAS_URL"; \
    sha256sum /out/lib/* /out/data/* /out/data-test/*

# Stage 2: the api service.
FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY server.js mailer.js entrance.js ./
COPY kep/ ./kep/
COPY --from=iit /out/ ./vendor/iit/
USER node
EXPOSE 8787
CMD ["node", "server.js"]
