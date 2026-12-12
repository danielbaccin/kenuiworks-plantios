# F10 — QR Codes

## Escopo

A F10 usa a tabela `qr_codes` existente na migration inicial. Um código pode apontar para uma planta ou para um setor, nunca para ambos. O token público é aleatório, opaco e não utiliza IDs internos.

Esta entrega cobre a gestão e a resolução pública dos códigos pela API. A renderização/ impressão da imagem QR na interface web será integrada no frontend.

## Endpoints autenticados

Todos exigem JWT. Monitor (e administrador geral) pode criar/reativar e desativar códigos. Monitor e colaborador do mesmo núcleo podem consultar o código existente.

| Método | Rota | Permissão |
|---|---|---|
| GET | `/plants/:plantId/qr` | Monitor ou colaborador |
| POST | `/plants/:plantId/qr` | Monitor |
| DELETE | `/plants/:plantId/qr` | Monitor |
| GET | `/sectors/:sectorId/qr` | Monitor ou colaborador |
| POST | `/sectors/:sectorId/qr` | Monitor |
| DELETE | `/sectors/:sectorId/qr` | Monitor |

O POST é idempotente para um código ativo: se já existir, retorna o mesmo código sem gerar outro. Se estiver desativado, gera um novo token e reativa o registro. O DELETE desativa o código sem apagar o histórico.

As respostas de gestão incluem `token` e `publicPath`, por exemplo `/public/qr/{token}`. A interface web deve usar esse caminho como conteúdo do QR Code.

## Resolução pública

`GET /public/qr/:token`

Não exige JWT. Retorna apenas dados básicos de identificação da planta ou setor, espécie (quando aplicável), setor e núcleo. Não retorna observações privadas, dados de usuários ou informações internas de auditoria.

Tokens inválidos, desativados, ou vinculados a plantas/setores/núcleos inativos retornam HTTP 404.

## Auditoria e persistência

- Reutiliza `qr_codes` da migration `0001_initial_schema.sql`; não requer migration.
- Tokens são gerados com `crypto.randomBytes(32)` em Base64URL.
- Criação e reativação geram evento em `audit_events` com `entity_type = 'qr_code'`.
- Desativação também gera evento de auditoria.
- O índice único existente garante no máximo um registro QR por planta ou setor.

## Testes funcionais sugeridos

1. Monitor cria QR de uma planta: HTTP 201.
2. Monitor consulta QR da planta: HTTP 200 com o mesmo token.
3. Monitor repete POST: HTTP 200 com o mesmo token (idempotência).
4. Colaborador do núcleo consulta QR: HTTP 200.
5. Colaborador tenta criar/desativar: HTTP 403.
6. Usuário de outro núcleo tenta consultar: HTTP 403.
7. GET público com token válido: HTTP 200 com dados públicos da planta.
8. GET público com token inválido: HTTP 404.
9. Monitor desativa QR: HTTP 204; GET público passa a retornar 404.
10. Conferir eventos `create`/`update` de `qr_code` em `audit_events`.
