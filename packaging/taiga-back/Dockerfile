# Taiga backend for TaigAYA: LDAP sign-in (taiga-contrib-ldap-auth-ext) plus
# the small taigaya_taiga app that fixes account creation and LDAP fallback.
# Build on a connected machine; the offline bundle ships the built image.
#   docker build --build-arg TAIGA_BACK_IMAGE=taigaio/taiga-back:latest -t taigaya/taiga-back packaging/taiga-back
ARG TAIGA_BACK_IMAGE=taigaio/taiga-back:latest
FROM ${TAIGA_BACK_IMAGE}
RUN pip install --no-cache-dir "taiga-contrib-ldap-auth-ext==0.5"
COPY taigaya_taiga /taiga-back/taigaya_taiga
COPY taigaya_settings.py /tmp/taigaya_settings.py
# Append (not import) so the block can extend INSTALLED_APPS from config.py.
RUN cat /tmp/taigaya_settings.py >> /taiga-back/settings/config.py && rm /tmp/taigaya_settings.py
