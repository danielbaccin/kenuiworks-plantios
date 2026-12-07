# Ambiente de desenvolvimento

## Local (Mac)

Executar localmente apenas:
- Next.js (web)
- Fastify (API)

## Remoto (Easypanel)

Utilizar as instâncias existentes:
- PostgreSQL
- MinIO

## Conectividade

O computador de desenvolvimento precisa alcançar os serviços do VPS por um caminho seguro. Preferir VPN ou rede privada. Não publicar portas de banco ou armazenamento sem controles adequados.

## Variáveis

Configurar as credenciais no arquivo local `.env`, ignorado pelo Git. Em produção, configurar as mesmas variáveis na aplicação do Easypanel.

## Migrations

As migrations ficam versionadas em `database/migrations`. Antes de aplicar em qualquer banco compartilhado ou de produção:
1. conferir o alvo da conexão;
2. realizar backup;
3. revisar a migration;
4. aplicar de forma controlada.
