# KenuiWorks — Gestão de Plantios

Plataforma para gestão e acompanhamento de plantios organizados por núcleos, setores e plantas.

## Stack

- **Monorepo:** pnpm workspaces
- **Web:** Next.js + React + TypeScript
- **API:** Fastify + TypeScript
- **Banco de dados:** PostgreSQL existente no Easypanel
- **Arquivos:** MinIO existente no Easypanel

## Desenvolvimento local

O Mac executa somente a aplicação web e a API. PostgreSQL e MinIO são serviços remotos já mantidos no Easypanel.

### Requisitos

- Node.js 22 ou superior
- pnpm 12
- Acesso de rede seguro ao PostgreSQL e MinIO do Easypanel

### Instalação

```bash
corepack enable
pnpm install
cp .env.example .env
```

Preencha o `.env` com as credenciais e endpoints dos serviços remotos. Nunca versione credenciais reais.

### Executar

```bash
pnpm dev
```

- Web: http://localhost:3000
- API: http://localhost:3333

## Infraestrutura

Não é necessário executar PostgreSQL, MinIO ou Docker no Mac para o desenvolvimento diário. A aplicação conecta-se às instâncias já existentes no Easypanel.

Docker poderá ser usado posteriormente para empacotar e implantar web/API, caso seja conveniente. Não criaremos containers locais para duplicar os serviços de infraestrutura existentes.

## Princípios do projeto

- Isolamento de dados por núcleo.
- Um monitor obrigatório por núcleo.
- Colaboradores podem registrar informações em qualquer setor do próprio núcleo.
- Histórico de atividades com autoria e rastreabilidade.
- QR Codes permanentes para plantas e setores.
- Páginas públicas com publicação controlada.
- Fotos armazenadas no MinIO; o PostgreSQL guarda apenas metadados e referências dos objetos.

## Estrutura

```text
apps/
  web/          # Aplicação Next.js
  api/          # API Fastify
packages/
  shared/       # Tipos e contratos compartilhados
database/
  migrations/   # Migrações SQL
  seeds/        # Dados iniciais de desenvolvimento
docs/
  architecture/
  requirements/
```

## Segurança operacional

- Não exponha PostgreSQL ou MinIO diretamente à internet sem controles de rede e autenticação.
- Prefira VPN ou rede privada para acessar os serviços do VPS durante o desenvolvimento.
- Utilize usuários, buckets e permissões dedicados ao projeto.
- Nunca execute migrations destrutivas diretamente em produção sem revisão e backup.
