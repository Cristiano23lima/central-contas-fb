// Os nomes do painel também identificam os status nativos no Dolphin.
export const STATUS = [
  { key: 'config', label: 'Em configuração', sub: 'cadastro e acessos', color: 'orange' },
  { key: 'aquecendo', label: 'Aquecendo', sub: 'preparação em curso', color: 'purple' },
  { key: 'pronta_bm', label: 'Pronta para criar BM', sub: 'aquecimento concluído', color: 'green' },
  { key: 'pronta', label: 'Pronta para entrega', sub: 'disponível para o gestor', color: 'green' },
  { key: 'anunciando', label: 'Entregue / em uso', sub: 'com o gestor de tráfego', color: 'blue' },
  { key: 'bloqueada', label: 'Bloqueada', sub: 'precisa de ação', color: 'red' },
  { key: 'inativa', label: 'Inativa', sub: 'fora de uso', color: 'orange' }
];
