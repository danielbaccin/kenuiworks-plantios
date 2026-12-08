# F05 — Catálogo de espécies e gestão de plantas

## Escopo
- Catálogo compartilhado de espécies, consultável por usuários autenticados e administrado pelo administrador global.
- Cadastro, edição e exclusão de espécies. A exclusão é bloqueada quando a espécie já está vinculada a uma planta.
- Cadastro e consulta de plantas por núcleo.
- Monitor e colaborador podem cadastrar, consultar, editar e alterar o status das plantas do próprio núcleo. O administrador global pode operar em qualquer núcleo ativo.
- Toda criação, edição e alteração de status gera evento em `audit_events` na mesma transação.

## Catálogo de espécies

| Método | Rota | Permissão |
|---|---|---|
| GET | `/plant-species` | Usuário autenticado ativo |
| POST | `/plant-species` | Administrador global |
| PUT | `/plant-species/:id` | Administrador global |
| DELETE | `/plant-species/:id` | Administrador global |

Categorias aceitas: `main`, `companion`, `other`.

## Plantas

| Método | Rota | Permissão |
|---|---|---|
| GET | `/nuclei/:nucleusId/plants` | Monitor, colaborador ou admin |
| POST | `/nuclei/:nucleusId/plants` | Monitor, colaborador ou admin |
| GET | `/plants/:id` | Membro ativo do núcleo ou admin |
| PUT | `/plants/:id` | Membro ativo do núcleo ou admin |
| PATCH | `/plants/:id/status` | Membro ativo do núcleo ou admin |

A listagem aceita os filtros opcionais `status` e `sectorId`. O setor de uma planta precisa estar ativo e pertencer ao núcleo da rota. A espécie, quando informada, precisa existir.

Status: `active`, `needs_attention`, `deceased`, `removed`.
Situação de irrigação: `yes`, `no`, `unknown`.

A remoção é lógica: use `PATCH /plants/:id/status` com `{"status":"removed"}`. Assim o registro e o histórico permanecem disponíveis no banco.

## Exemplos

Criar planta:

```json
{
  "sectorId": "UUID_DO_SETOR",
  "speciesId": "UUID_DA_ESPECIE",
  "code": "CHAC-001",
  "name": "Chacrona 01",
  "plantedAt": "2026-12-08",
  "latitude": -4.123,
  "longitude": -38.456,
  "irrigationStatus": "yes",
  "status": "active",
  "observations": "Muda em desenvolvimento"
}
```

Filtrar plantas:

```http
GET /nuclei/UUID_DO_NUCLEO/plants?status=active&sectorId=UUID_DO_SETOR
```

Alterar status:

```json
{ "status": "needs_attention" }
```

## Fora do escopo desta entrega
Upload de fotos/MinIO, histórico de tratos culturais, participantes de atividades, QR Codes e páginas públicas.
