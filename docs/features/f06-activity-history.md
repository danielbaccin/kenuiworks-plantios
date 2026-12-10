# F06 — Histórico de atividades e tratos culturais

## Escopo

- Registro de atividades vinculadas obrigatoriamente a um setor e opcionalmente a uma planta.
- Tipos: `planting`, `watering`, `fertilization`, `pruning`, `inspection`, `maintenance`, `photo`, `other`.
- Data/hora em que a atividade foi realizada (`performed_at`).
- Identificação livre de quem executou (`performed_by`) e identificação autenticada de quem registrou (`recorded_by_user_id`).
- Consulta cronológica, com filtros por setor, planta e tipo.
- Monitor pode editar atividades do próprio núcleo. Colaborador pode registrar e consultar.
- Criação e edição geram eventos em `audit_events` na mesma transação.

## Permissões e rotas

| Método | Rota | Permissão |
|---|---|---|
| GET | `/nuclei/:nucleusId/activities` | Monitor, colaborador ou admin |
| POST | `/nuclei/:nucleusId/activities` | Monitor, colaborador ou admin |
| GET | `/activities/:id` | Membro ativo do núcleo ou admin |
| PUT | `/activities/:id` | Monitor ou admin |

A atividade sempre pertence a um setor ativo do núcleo. Se `plantId` for informado, a planta precisa pertencer ao mesmo setor e não pode estar removida. O núcleo e o setor precisam estar ativos.

## Exemplo de cadastro

```json
{
  "sectorId": "UUID_DO_SETOR",
  "plantId": "UUID_DA_PLANTA_OU_NULL",
  "activityType": "fertilization",
  "title": "Adubação das chacronas",
  "description": "Adubação orgânica realizada no mutirão.",
  "performedAt": "2026-12-08T09:30:00-03:00",
  "performedBy": "Daniel Baccin e C. Marlon"
}
```

A resposta também contém `recorded_by_user_id`, que identifica o usuário autenticado responsável pelo registro.

## Migração

Antes de iniciar a API atualizada, executar no banco a migration `database/migrations/0002_care_activity_performed_by.sql`. Ela adiciona apenas a coluna `performed_by` à tabela `care_activities`.
