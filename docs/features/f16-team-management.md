# F16 — Gestão de equipe

## Escopo

- Administrador geral consulta as equipes dos núcleos ativos.
- Administrador geral gera convites de monitor e colaborador.
- Monitor acessa o menu Equipe e gerencia apenas colaboradores do próprio núcleo.
- Colaborador não possui acesso à gestão da equipe.
- Administrador geral pode inativar monitores; administradores e monitores podem inativar colaboradores dentro do escopo autorizado.
- O sistema mantém no máximo um monitor ativo por núcleo, conforme índice parcial existente.

## Convites por link

- O administrador ou monitor autorizado gera o link na tela Equipe.
- Convites são vinculados a e-mail, núcleo e papel.
- Token aleatório de uso único; somente o hash SHA-256 é persistido.
- Validade: 72 horas.
- A pessoa convidada define nome e senha (mínimo de 12 caracteres) na página de aceite.
- O link é retornado apenas na criação. Configure `WEB_APP_URL` no ambiente da API para compor a URL pública.

## Banco de dados

Executar `database/migrations/0003_f16_team_invitations.sql` uma única vez em cada ambiente, após as migrations anteriores. Fazer backup e conferir o banco selecionado antes da execução.

## Rotas

- `GET /team/me`: vínculo ativo do usuário autenticado.
- `GET /nuclei/:nucleusId/team`: membros e convites pendentes.
- `POST /nuclei/:nucleusId/team/invitations`: gerar convite.
- `PATCH /team/members/:membershipId/deactivate`: inativar vínculo de colaborador; monitor somente por administrador.
- `POST /auth/accept-invitation`: aceitar convite e criar conta.

## Validações

Testar permissões de administrador, monitor e colaborador; isolamento entre núcleos; expiração e reutilização de token; e restrição de monitor único.
