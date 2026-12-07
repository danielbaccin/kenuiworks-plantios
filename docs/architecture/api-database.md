# API — PostgreSQL

A API utiliza `pg` com um pool compartilhado.

## Variáveis

- `DATABASE_URL`: string de conexão do usuário de aplicação `plantios_app`.
- `DATABASE_SSL=true`: exige TLS e valida o certificado com as autoridades confiáveis do Node.js.
- `DATABASE_SSL=false`: permitido somente em rede privada/VPN; não usar para tráfego público.
- `DATABASE_POOL_MAX`: máximo de conexões (padrão 10).

Não desative a validação de certificado para contornar erros TLS. Se o PostgreSQL apresentar certificado privado, configure a CA confiável na infraestrutura e na conexão.

## Endpoints iniciais

- `GET /health`: saúde do processo.
- `GET /health/database`: valida conexão PostgreSQL.
- `GET /nuclei`: lista núcleos ativos.

O endpoint de núcleos ainda é uma rota interna de desenvolvimento. Antes de disponibilizar a API em rede pública, implementar autenticação e autorização por núcleo.

## Desenvolvimento

A API carrega o arquivo `.env` da raiz do monorepo por meio de `dotenv/config`. O arquivo real não deve ser versionado.
