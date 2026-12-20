# Central de atestados Nexus
O módulo oferece cadastro clínico personalizado, impressão bilíngue e registro privado por veterinário aprovado. O PDF gerado pelo navegador é um atestado clínico sem assinatura digital. O profissional deve assiná-lo externamente com a modalidade adequada, conferir o resultado e anexá-lo ao registro. O sistema não verifica criptograficamente o arquivo anexado.

## Implantação
1. Revisar a migração `20261216_nexus_health_certificates.sql` no projeto Supabase correto e aplicá-la pelo pipeline de migrações ou SQL Editor. Ela depende de `public.veterinarios(user_id,nome,crmv,aprovado)` e Supabase Storage.
2. Verificar políticas existentes de Storage e permissões de atualização do cadastro profissional. Políticas permissivas existentes podem ampliar acesso. Testar isolamento entre duas contas aprovadas e uma não aprovada.
3. Publicar os arquivos HTML e JS junto ao dashboard e ao `supabase.js` existente. A entrada fica em Documentos clínicos → Atestados veterinários.
4. Testar impressão, assinatura externa, anexo e leitura privada. O anexo é imutável pelo cliente. Para corrigir, crie novo registro e siga o procedimento de retenção/auditoria da clínica.
5. Definir política de retenção e acesso aos dados pessoais antes da operação comercial.

## Limites e fluxo oficial
- O atestado é emitido pelo profissional responsável pelo exame. A confirmação na interface é uma declaração do profissional.
- O modelo bilíngue é uma adaptação clínica dos campos do modelo geral AS-1. Para o Canadá, obtenha o atestado/formulário exigido no próprio e-CVI e confira os requisitos específicos de espécie, finalidade e idade. O PDF do Nexus não substitui o formulário exigido nem o CVI.
- A solicitação e a emissão do CVI são realizadas pelo fluxo oficial do MAPA/Vigiagro. O Canadá exige solicitação por veterinário habilitado no Gov.br e chancela física conforme orientação do MAPA. O Nexus não transmite solicitações nem possui integração oficial com o e-CVI.
- GTA e SNCR são atalhos para os serviços oficiais. Emissão depende da habilitação, numeração e integração exigidas pela autoridade competente. Nenhum número oficial é gerado aqui.
- A validação da assinatura eletrônica deve ser feita no serviço apropriado, por exemplo VALIDAR/ITI quando aplicável.

## Fontes
- MAPA, serviço Canadá: https://www.gov.br/pt-br/servicos/solicitar-certificado-veterinario-internacional-para-viajar-com-seu-cao-ou-gato-para-o-canada
- MAPA, requisitos e habilitação: https://www.gov.br/agricultura/pt-br/assuntos/vigilancia-agropecuaria/animais-estimacao/sair-do-brasil
- CFIA: https://inspection.canada.ca/en/importing-food-plants-animals/pets
- CFMV, documentos veterinários: Resolução 1321/2020
- CFMV, telemedicina: Resolução 1465/2022

## Testes
`node --test central-atestados.test.cjs` executa os testes unitários sem dependências. Os testes de integração com Supabase e assinatura requerem ambiente autorizado.
