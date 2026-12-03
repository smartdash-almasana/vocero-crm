# PymIA Secretaría · Gate 0/1
Estado: configuración candidata, no desplegada ni certificada. 2026-12-03.

## Versiones y aislamiento
- Vocero 2.12.2: upstream 992ccd31839e4148ffcf78b70317cb8708fc2b89.
- Nea 2.0.2: upstream 249d05a78bc114fcef16e8ad8160abda362782ec.
- Ambos forks: integration/pymia-secretaria. main permanece intacta.
- Imágenes upstream con tags exactos; verificar digest y procedencia antes de promover. No contienen cambios de aplicación PymIA.
- Compute Engine candidato; acceso al piloto por túnel IAP/SSH. Sin dominio, sin webhook público, sin Meta real, sin conexión a PymIA Core. No provisionar sin presupuesto autorizado.
- Compose usa PostgreSQL 16 aislado y esquema nea, adjuntos en volumen, agenda activada, Nea estándar por API bot, timezone AR. No requiere MinIO en piloto. El laboratorio requiere configurar un modelo; no hay IA configurada inicialmente.

## Puesta en marcha en VM autorizada (no Cloud Shell como servidor permanente)
Requisitos: Docker Engine + Compose v2, openssl, curl, acceso al repositorio, disco persistente. Clonar rama de integración. Desde la raíz:

```bash
bash deploy/pymia/init-pilot-env.sh
docker compose -p pymia-secretaria --env-file deploy/pymia/.env.pilot -f deploy/pymia/compose.pilot.yml config --quiet
docker compose -p pymia-secretaria --env-file deploy/pymia/.env.pilot -f deploy/pymia/compose.pilot.yml pull
docker compose -p pymia-secretaria --env-file deploy/pymia/.env.pilot -f deploy/pymia/compose.pilot.yml up -d --wait
curl -fsS http://127.0.0.1:3000/api/health
docker compose -p pymia-secretaria --env-file deploy/pymia/.env.pilot -f deploy/pymia/compose.pilot.yml exec -T nea python -c 'import urllib.request; print(urllib.request.urlopen("http://127.0.0.1:8000/health").read().decode())'
```

Revisar versión, DB, medios y readiness; /health 200 no acredita conversación. No mostrar logs con PII o secretos. Acceder desde equipo autorizado por túnel a localhost:3000. Registrar primer owner y cerrar registro público; configurar marca y cuenta individual. No habilitar agente real ni añadir WABA. Seleccionar IA con presupuesto autorizado; ejecutar laboratorio interno sin mensajes reales. No reutilizar las credenciales del sandbox en producción. Para producción: Secret Manager, DNS/TLS, firma real Meta, allowlist controlada, backup/restore, roles y red; mantener Nea y DB privados.

## Gate 0: evidencia exigida
En Vocero: pnpm install --frozen-lockfile, pnpm typecheck, pnpm lint, pnpm test y pnpm build (usar versión pnpm del package.json).
En Nea: entorno Python compatible, pip install -r requirements-dev.txt más dependencias runtime según README, pytest -q; suite PostgreSQL con base desechable. Registrar SHA, resultados y errores. Comprobar contrato real /api/bot/context, profile, availability, bookings y handoff, despacho firmado, dedup, reinicios y ausencia de doble respuesta. Tests upstream no equivalen a ejecución nuestra.
Gate de agenda: horario AR, disponibilidad real, evento, conflicto, reprogramación; Google Calendar/Meet sólo tras OAuth autorizado. Si falla, escalar a persona.
No ejecutar docker compose down -v; preserve volúmenes. Para detener: docker compose con mismos argumentos stop. Antes de migrar o promover, respaldo probado de base y adjuntos.

## Arquitectura de producto (propuesta, no integración implementada)
PymIA Empresa: una identidad y experiencia integradas, módulos desacoplados por contratos. CRM/secretaría es autoridad de prospectos, mensajes, seguimiento y agenda. PymIA Core es autoridad de tenant, expediente, entrevista, evidencia, cálculo y diagnóstico. Agenda usa Vocero y calendario autorizado; socios aprueban precios, propuestas, contratos y alta. No compartir tablas ni credenciales con Core.
Futuro puente explícito: lead calificado -> revisión humana -> autorización de alta -> API del Core crea o vincula empresa/expediente con idempotencia -> devuelve identificador estable. Estado y enlace retornan al CRM. Registrar actor, consentimiento, timestamp, correlación y resultado. Nunca copiar Excel o evidencias sensibles a WhatsApp. Autenticación federada y navegación única son propuestas; no se inventan endpoints ni se altera el Core sin auditar su contrato actual.
Primero Argentina, segundo número Uruguay pendiente de verificar (esquema upstream limita credenciales por organización). CRM Excel actual sigue autoridad hasta migración reconciliada. Gmail/landing después. Sin precios definidos.
