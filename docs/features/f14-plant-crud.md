# F14 — CRUD de plantas

## Escopo
- A listagem de plantas oferece ação para iniciar um cadastro.
- O formulário permite cadastrar e editar identificação, setor, espécie, data do plantio, descrição, status, irrigação e observações.
- O administrador geral seleciona o núcleo; monitor e colaborador operam no núcleo ao qual possuem vínculo ativo.
- O detalhe da planta oferece acesso à edição.
- O cadastro cria o QR Code público da planta na mesma transação do registro, incluindo evento de auditoria. Se a criação do QR Code falhar, o cadastro inteiro é revertido.

## Endpoints existentes reutilizados
- `POST /nuclei/:nucleusId/plants`
- `PUT /plants/:id`
- `GET /plants/:id/detail`
- `GET /nuclei/:nucleusId/sectors`
- `GET /plant-species`
- `POST /plants/:plantId/qr` permanece disponível para gestão/recriação posterior do QR.

## Interface
- `/plants/new`: cadastro.
- `/plants/:id/edit`: edição.
- Formulário responsivo em tela única, com seções de identificação/localização e acompanhamento.
- Upload de fotos e captura de GPS ficam fora desta entrega e serão tratados na F15.

## Validação funcional
1. Admin seleciona núcleo e setor e cadastra planta.
2. Monitor cadastra planta no próprio núcleo.
3. Colaborador cadastra planta no próprio núcleo.
4. Cadastro cria registro em `qr_codes` e evento em `audit_events`.
5. Detalhe da planta apresenta o QR Code recém-criado.
6. Edição atualiza os dados e preserva o QR Code.
7. Código duplicado no mesmo setor retorna mensagem de conflito.
8. Usuário sem vínculo não consegue consultar ou alterar plantas de outro núcleo.
9. Verificar formulário em desktop e celular.
