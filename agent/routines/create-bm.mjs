// O operador cria o BM e a Central não pede mais esta etapa. O arquivo continua
// porque o agente instalado na VPS o importa. Aqui nada é criado.
export default async function createBM(page, plan, report) {
  report.push('O BM fica com o operador. O agente não criou nada.');
  return null;
}
