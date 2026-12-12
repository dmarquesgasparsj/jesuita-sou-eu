# Revisão de privacidade e segurança · O jesuíta sou eu

**12 de dezembro de 2026** · Aplicação web, instalação pelo navegador e integração com o programa Windows. A revisão partiu da versão 0.9.5 do GitHub. Não abrange o APK antigo nem outras publicações.

## O que acontece à fotografia

A câmara só é pedida ao tocar no botão e o pedido exclui o áudio. O navegador obtém os modelos e retratos do site. A imagem do visitante é comparada localmente com os 45 retratos. Na revisão do código da aplicação não encontrei um envio da fotografia ou do vetor facial, nem uma gravação desses dados em armazenamento persistente. O alojamento recebe os pedidos normais de ficheiros. A preferência de cor é o único valor que a aplicação grava no armazenamento local de preferências.

A nova versão repõe a área de captura, liberta o endereço temporário do ficheiro e preenche o vetor facial do visitante com zeros quando termina a comparação ou chega um resultado cancelado. Para apresentar o resultado, mantém apenas os três retratos da galeria, sem as distâncias numéricas. A aplicação não apaga o original escolhido no aparelho. A libertação de memória pelo navegador e pelo sistema operativo está fora do seu controlo.

## O que mudou e como verificar

| Situação | Comportamento esperado |
| --- | --- |
| Alguém sai do stand com a câmara aberta | A pré-visualização termina ao fim de 45 segundos. No modo normal o limite é 90 segundos. |
| A pessoa abre a galeria, cancela ou muda de aplicação | A câmara desliga-se e um resultado tardio não reaparece. |
| A pessoa toca em «Nova pessoa» | Desaparecem o resultado, a legenda, o texto alternativo e as fichas abertas. A próxima captura começa pela câmara frontal. |
| Alguém toca no logótipo | A língua e o modo stand mantêm-se. A ligação para copiar inclui apenas as opções da aplicação. |
| A página aparece dentro de outra | A câmara e o seletor de ficheiros ficam indisponíveis. É possível abrir a aplicação à parte. |
| É escolhido um ficheiro | São verificados os primeiros dados do ficheiro, o tamanho, o formato e as dimensões antes da leitura da imagem. |
| É preparada a utilização sem rede | A lista tem de corresponder à versão do serviço e conter apenas caminhos internos. O teste verifica a presença dos recursos públicos. |

A página limita scripts, estilos e pedidos de dados à sua origem. O navegador verifica a integridade da biblioteca de comparação. Os créditos e biografias abrem apenas em destinos HTTPS previstos no catálogo. O programa Windows e a configuração Vercel incluem ainda cabeçalhos específicos para impedir a incorporação da página. No GitHub Pages a própria aplicação desativa os controlos de fotografia quando está incorporada.

## Ensaios e limites

- `npm test` verifica as cinco línguas, 45 fichas, 105 imagens, seis casos de ficheiro inválido ou excessivo, cancelamento, temporizadores, restrições de incorporação e 140 recursos sem rede. Os testes de câmara usam uma simulação.
- A demonstração no navegador, com o modelo local e um retrato de Inácio de Loyola, apresentou a ficha e permitiu voltar ao início e explorar a galeria.
- No ensaio de CPU, os 45 retratos do catálogo e uma repetição dos primeiros cinco deram 47 resultados e três recusas. O motor terminou cada ciclo com os mesmos 319 tensores ativos que tinha depois de carregar os quatro modelos. O teste mede a estabilidade do motor. Estes retratos incluem pinturas e gravuras e não permitem estimar a taxa de sucesso com visitantes. O ensaio pode ser repetido com `node scripts/check-local-sessions.cjs` num ambiente de desenvolvimento com Sharp.
- Antes de um evento, testa a câmara física, a rotação do ecrã, o bloqueio e o regresso à aplicação no aparelho do stand. Confirma a disponibilidade dos recursos com a rede desligada.
- O modo stand pode ser desativado pelo utilizador. Num aparelho partilhado, usa o modo de aplicação única do sistema se precisares de limitar o acesso a outras aplicações.

Esta revisão não certifica o navegador, o dispositivo, o alojamento nem o cumprimento de requisitos legais. Não foram feitos testes intrusivos ao serviço em produção.
