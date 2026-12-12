# F09 — Configuração de irrigação

## Escopo

A configuração de irrigação pertence ao setor e é armazenada em `sector_irrigation_settings`, tabela criada pela migration inicial. Cada setor pode ter no máximo uma configuração.

Esta funcionalidade não substitui:
- `plants.irrigation_status`: informa se uma planta recebe irrigação (`yes`, `no` ou `unknown`);
- atividades `watering` em `care_activities`: registram irrigações efetivamente realizadas.

## Tipos de sistema

| Valor da API/banco | Significado |
|---|---|
| `manual` | Manual |
| `sprinkler` | Aspersão |
| `drip` | Gotejamento |
| `other` | Outro |
| `none` | Sem sistema de irrigação |
| `unknown` | Não informado |

A frequência semanal é numérica e aceita valores entre 0 e 14. A programação e as observações são textos livres.

## Endpoints

Todos exigem JWT e operam somente sobre setores ativos de núcleos ativos.

| Método | Rota | Permissão |
|---|---|---|
| GET | `/sectors/:id/irrigation` | Monitor ou colaborador do núcleo |
| PUT | `/sectors/:id/irrigation` | Monitor do núcleo |

O administrador geral também possui acesso, conforme a regra de autorização compartilhada da API.

### Consultar configuração

`GET /sectors/{sectorId}/irrigation`

Quando ainda não existe configuração, a resposta é `{ "data": null }`.

### Criar ou atualizar configuração

`PUT /sectors/{sectorId}/irrigation`

Exemplo de corpo:

```json
{
  "systemType": "sprinkler",
  "frequencyPerWeek": 2,
  "scheduleDescription": "Terças e sextas pela manhã",
  "notes": "Algumas plantas ainda não recebem irrigação."
}
```

O PUT funciona como substituição da configuração: campos opcionais omitidos ou enviados como `null` são gravados como `null`.

## Persistência e auditoria

- Reutiliza `sector_irrigation_settings` da migration `0001_initial_schema.sql`; não requer migration adicional.
- O registro é criado na primeira chamada PUT e atualizado nas chamadas seguintes.
- `updated_by_user_id` recebe o usuário autenticado.
- Criação e atualização geram eventos em `audit_events` com `entity_type = 'sector_irrigation_settings'`.
- A gravação da configuração e do evento de auditoria ocorre na mesma transação.
- A atualização bloqueia o setor durante a operação para serializar alterações concorrentes.

## Testes funcionais sugeridos

1. Monitor consulta setor sem configuração e recebe `data: null`.
2. Monitor cria configuração e recebe os valores persistidos.
3. Monitor consulta novamente e recebe a configuração criada.
4. Monitor atualiza a configuração e confirma os novos valores.
5. Colaborador consulta a configuração com sucesso.
6. Colaborador tenta executar PUT e recebe HTTP 403.
7. Usuário de outro núcleo tenta consultar e recebe HTTP 403.
8. Frequência menor que 0 ou maior que 14 é rejeitada pela validação do schema.
9. Setor inexistente ou inativo retorna HTTP 404.
10. Conferir os eventos de criação e atualização em `audit_events`.
