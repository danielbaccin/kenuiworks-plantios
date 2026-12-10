# F07 — Fotos das plantas

## Escopo

A primeira versão gerencia fotos vinculadas diretamente às plantas. Fotos de setores e atividades ficam fora deste escopo.

## Configuração da API

Adicionar ao ambiente da API (não ao serviço MinIO):

```env
MINIO_ENDPOINT=palestrashow-minio.v1aaan.easypanel.host
MINIO_PORT=443
MINIO_USE_SSL=true
MINIO_ACCESS_KEY=plantios-api
MINIO_SECRET_KEY=<segredo do usuário plantios-api>
MINIO_BUCKET=plantios
```

O endpoint deve ser informado sem `https://` ou caminho. Não usar `MINIO_ROOT_USER` nem `MINIO_ROOT_PASSWORD` na API. O bucket deve existir previamente e permanecer privado.

## Limites e formatos

- JPEG, PNG e WebP.
- Tamanho máximo: 8 MiB por arquivo.
- O servidor verifica o MIME type e a assinatura binária do arquivo.
- O nome original não é usado como chave do objeto; a chave é gerada pela API.

## Endpoints

Todos exigem JWT.

| Método | Rota | Permissão |
|---|---|---|
| POST | `/plants/:plantId/photos` | Monitor ou colaborador do núcleo |
| GET | `/plants/:plantId/photos` | Monitor ou colaborador do núcleo |
| PATCH | `/plants/:plantId/photos/:photoId/cover` | Monitor do núcleo |
| PATCH | `/plants/:plantId/photos/:photoId/visibility` | Monitor do núcleo |
| DELETE | `/plants/:plantId/photos/:photoId` | Monitor do núcleo |

### Upload

Enviar `multipart/form-data` com:
- `file`: arquivo de imagem (obrigatório);
- `caption`: texto opcional;
- `isCover`: `true` ou `false` (opcional);
- `isPublic`: `true` ou `false` (opcional).

Exemplo com cURL:

```bash
curl -X POST "$API_URL/plants/$PLANT_ID/photos" \
  -H "Authorization: Bearer $TOKEN" \
  -F "file=@./foto.jpg" \
  -F "caption=Mariri no setor" \
  -F "isCover=true"
```

### URLs das imagens

A API devolve URLs pré-assinadas de leitura com validade de cinco minutos. Isso vale também para fotos marcadas como públicas nesta etapa: o bucket continua privado e a API não expõe credenciais nem habilita acesso anônimo direto.

## Persistência e auditoria

- Objeto armazenado em `plantios/plants/{plantId}/{photoId}.{ext}`.
- Metadados registrados em `media_assets` e `plant_photos`.
- Apenas uma foto de capa por planta, garantida pelo índice único já existente.
- Operações de criação, alteração de capa/visibilidade e exclusão geram eventos em `audit_events`.
- O F07 reutiliza as tabelas da migration `0001_initial_schema.sql`; não requer migration adicional.

## Dependências

O pacote da API adiciona `minio` e `@fastify/multipart`. Após atualizar a branch, executar `pnpm install` na raiz para atualizar `pnpm-lock.yaml` antes de instalar/buildar em ambiente com lockfile congelado.
