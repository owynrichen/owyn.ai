# syntax=docker/dockerfile:1
# Pocket TTS (Kyutai), the fallback voice (docs/architecture/tts.md): its standalone CPU server with the English
# weights and a few stock voices baked in. No token, no Python, nothing downloaded at run time.
# Build: docker build -t owyn-pocket-tts deploy/pocket-tts
# Run:   docker run --rm -p 8000:8000 --read-only --network=bridge owyn-pocket-tts

FROM rust:1.100-bookworm@sha256:ee8a3230f0354f37138a93947f3e75893448215e160623e125340aa2da114b1d AS build
# the release's commit (v4.0.1); Cargo.lock pins the crates
ARG POCKET_TTS_COMMIT=a922b912dfa366975294afb568d815b305acde5d
# the k3s VMs' virtual CPU has SSE4.2 but no AVX2; upstream builds x86-64-v3. Use v3 on hosts that pass AVX2 through
ARG TARGET_CPU=x86-64-v2
RUN apt-get update && apt-get install -y --no-install-recommends cmake && rm -rf /var/lib/apt/lists/*
WORKDIR /src
RUN git init -q . \
  && git fetch -q --depth 1 https://github.com/kyutai-labs/pocket-tts.git "$POCKET_TTS_COMMIT" \
  && git checkout -q FETCH_HEAD
RUN cd rust && RUSTFLAGS="-C target-cpu=$TARGET_CPU" cargo build --release --locked \
  && install -Ds target/release/pocket-tts /out/pocket-tts && cp ../LICENSE /out/LICENSE

# the model (CC-BY 4.0, the ungated weights without voice cloning) and stock voices, at the revisions the release pins
FROM build AS models
ARG VOICES="george bill_boerst michael stuart_bell marius"
ENV HF_HOME=/models
RUN for v in $VOICES; do /out/pocket-tts generate --voice "$v" --text "Hello." || exit 1; done \
  && rm -rf /models/xet /models/hub/.locks

FROM gcr.io/distroless/cc-debian12:nonroot@sha256:9dac0a79194e45a7da0158a9c6da57b217585af0786db3845d1f0ec1a0dd182f
COPY --from=build /out/pocket-tts /usr/local/bin/pocket-tts
COPY --from=build /out/LICENSE /licenses/pocket-tts
COPY NOTICE /licenses/NOTICE
COPY --from=models /models /models
ENV HF_HOME=/models \
    HF_HUB_OFFLINE=1 \
    RAYON_NUM_THREADS=2
USER 65532:65532
EXPOSE 8000
ENTRYPOINT ["/usr/local/bin/pocket-tts"]
CMD ["serve", "--host", "0.0.0.0", "--port", "8000", "--default-voice", "george"]
