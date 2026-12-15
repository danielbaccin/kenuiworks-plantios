# F15 — Fotos e geolocalização das plantas

## Escopo implementado
- Upload de fotos diretamente na ficha da planta.
- Legenda opcional e opção de definir a foto como capa.
- Exibição das fotos já vinculadas à planta.
- Captura de latitude/longitude usando a API de geolocalização do navegador.
- Edição manual das coordenadas.
- Persistência das coordenadas no cadastro e na edição da planta.
- Link para abrir as coordenadas no Google Maps.
- Proxy Next.js preserva o corpo binário multipart/form-data para que imagens não sejam corrompidas durante o encaminhamento à API.

## Infraestrutura existente reutilizada
- API de fotos F07: `POST /plants/:plantId/photos`.
- Bucket MinIO privado configurado pelas variáveis `MINIO_ENDPOINT`, `MINIO_PORT`, `MINIO_USE_SSL`, `MINIO_ACCESS_KEY`, `MINIO_SECRET_KEY` e `MINIO_BUCKET`.
- Limite de 8 MiB; formatos JPEG, PNG e WebP.
- URLs pré-assinadas para leitura.
- Tabelas `media_assets` e `plant_photos` da migration inicial.
- Colunas `plants.latitude` e `plants.longitude`, com validações de faixa na API e no banco.

## Observações
- O navegador exige HTTPS (ou localhost) e autorização do usuário para acessar a geolocalização.
- Se o usuário negar a permissão, pode informar latitude e longitude manualmente.
- Latitude e longitude devem ser preenchidas juntas.
- O bucket MinIO precisa existir e as credenciais da API precisam ter permissão para listar o bucket, enviar, ler e remover objetos.

## Roteiro de validação
1. Em localhost, abrir a ficha de uma planta e enviar JPEG, PNG e WebP.
2. Confirmar que a imagem aparece na ficha após o upload.
3. Confirmar que o primeiro upload vira capa automaticamente; testar também a opção de capa em uploads seguintes.
4. Testar arquivo maior que 8 MiB e tipo inválido; a API deve rejeitar.
5. Testar captura de GPS em dispositivo com permissão concedida.
6. Testar permissão negada e preenchimento manual.
7. Salvar planta nova com coordenadas e editar uma existente.
8. Confirmar latitude/longitude na ficha e abrir o link do mapa.
9. Repetir os testes em HTTPS no celular após deploy.
