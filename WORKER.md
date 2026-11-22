# Worker NDVI en GitHub Actions

El API (Render, plan gratuito) solo **encola** los trabajos de NDVI en la tabla `processing_jobs` de Supabase.
Quien los procesa es el worker (`src/worker.ts`): descarga las observaciones de Copernicus, sube los rásters
a Storage y marca el trabajo como completado. En producción corre gratis en GitHub Actions.

## Cómo funciona

- `.github/workflows/ndvi-worker.yml` se ejecuta **cada 15 minutos** y también **a demanda**.
- En cada ejecución el worker corre en modo `WORKER_DRAIN=1`:
  1. programa los refrescos diarios (`schedule_ndvi_jobs`, idempotente: un trabajo por parcela y día);
  2. procesa todos los trabajos en cola;
  3. termina. Con la cola vacía tarda unos segundos.
- `concurrency` evita dos ejecuciones a la vez; además la cola usa `for update skip locked`, así que
  un worker local y el de Actions pueden convivir sin duplicar trabajo.
- `WORKER_MAX_MINUTES` (25 por defecto) deja de reclamar trabajos antes del límite de 30 min del job.

## Puesta en marcha (una vez)

1. **Secrets del repositorio** (GitHub → Settings → Secrets and variables → Actions → New repository secret):

   | Secret | Valor |
   |---|---|
   | `SUPABASE_URL` | URL del proyecto Supabase |
   | `SUPABASE_SERVICE_ROLE_KEY` | clave *service role* de Supabase |
   | `CDSE_CLIENT_ID` | cliente OAuth de Copernicus Data Space |
   | `CDSE_CLIENT_SECRET` | secreto OAuth de Copernicus Data Space |

2. Sube el workflow a la rama `main` (los `schedule` solo se ejecutan desde la rama por defecto).
3. Pruébalo: GitHub → Actions → **NDVI worker** → **Run workflow**. El log debe terminar en
   `{"status":"queue-empty",...}`.

## Lanzamiento inmediato (opcional)

Sin esto, una petición de NDVI espera hasta la siguiente ejecución programada (≤ 15 min, a veces algo más:
GitHub puede retrasar los cron en horas punta). Para que empiece en ~1 minuto:

1. Crea un *fine-grained personal access token* en GitHub con acceso solo al repo `webmatehq/agroVisorBack`
   y el permiso **Actions: Read and write**.
2. En Render (servicio `agrovisor-api` → Environment) añade `GH_DISPATCH_TOKEN` con ese token.
   `GH_REPO` ya viene en `render.yaml`; `GH_WORKFLOW` (por defecto `ndvi-worker.yml`) y `GH_REF`
   (por defecto `main`) solo hacen falta si cambian.

El API lanza el workflow como mucho una vez por minuto al pedir un NDVI. Si el lanzamiento falla,
se registra un aviso y la ejecución programada vacía la cola igualmente.

## Coste

- Repositorio público: minutos de Actions ilimitados.
- Repositorio privado: el plan gratuito incluye una cuota mensual de minutos. Una ejecución con la cola
  vacía consume ~1 minuto facturable (instalación incluida); cada 15 min son ~2.900 ejecuciones al mes,
  por encima de la cuota gratuita habitual (2.000 min). En un repo privado sube el intervalo del cron
  (p. ej. `'0 * * * *'`, cada hora) y confía en el lanzamiento inmediato para las peticiones de usuarios.

## En local

`npm run worker` sigue funcionando como siempre: bucle continuo que consulta la cola cada 5 s.
Para probar el modo de Actions: `WORKER_DRAIN=1 npm run worker`.
