# Banco de dados — primeira migration

## Migration 0001

Arquivo: `database/migrations/0001_initial_schema.sql`

Cria a estrutura inicial do produto:
- usuários e papéis globais;
- núcleos e vínculos de monitores/colaboradores;
- setores e responsáveis opcionais;
- catálogo de espécies;
- plantas e fotografias;
- metadados de objetos armazenados no MinIO;
- configuração de irrigação por setor;
- atividades de setor/planta e participantes;
- QR Codes;
- páginas públicas;
- trilha de auditoria.

## Regras importantes

- O índice parcial impede mais de um monitor ativo por núcleo. A aplicação deverá garantir que todo núcleo ativo tenha exatamente um monitor.
- O responsável de setor precisa ser membro do mesmo núcleo.
- A atividade pode ser registrada para uma planta ou para o setor inteiro. Toda atividade exige autor do registro.
- Participantes da atividade são registrados separadamente do usuário que cadastrou o histórico.
- O PostgreSQL guarda bucket e object key do MinIO, nunca o binário da imagem.
- A publicação de dados e fotos é explícita; registros internos não são públicos por padrão.
- QR Code utiliza token público aleatório gerado pela aplicação.

## Execução

Conectar no banco dedicado `kenuiworks_plantios` pelo DBeaver e executar o arquivo completo.

Executar uma única vez. Não executar sobre banco que já contenha tabelas do produto.

Antes de executar em produção, conferir o banco selecionado e realizar backup.
