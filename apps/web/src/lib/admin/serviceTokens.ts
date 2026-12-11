import { createServiceToken, listServiceTokens, revokeServiceToken } from '../api.ts';
import { formatDateTimeBogota } from '../datetime.ts';
import { showToast } from '../toast.ts';

export function initServiceTokens() {
  const tbody = document.querySelector('#service-tokens-table tbody')!;
  const status = document.getElementById('service-tokens-status')!;
  const nameInput = document.getElementById('service-token-name') as HTMLInputElement;
  const created = document.getElementById('service-token-created')!;

  async function load() {
    tbody.replaceChildren();
    try {
      const list = await listServiceTokens();
      status.textContent = list.length ? '' : 'No hay tokens de servicio.';
      for (const t of list) {
        const tr = document.createElement('tr');
        const state = t.revoked_at ? `Revocado ${formatDateTimeBogota(t.revoked_at)}` : 'Activo';
        const cells = [t.name, t.user_email, formatDateTimeBogota(t.created_at),
          t.last_used_at ? formatDateTimeBogota(t.last_used_at) : 'Nunca', String(t.reports), state];
        for (const c of cells) { const td = document.createElement('td'); td.textContent = c; tr.append(td); }
        const td = document.createElement('td');
        if (!t.revoked_at) {
          const b = document.createElement('button');
          b.className = 'btn-danger btn-sm';
          b.textContent = 'Revocar';
          b.addEventListener('click', async () => {
            if (!window.confirm(`¿Revocar el token «${t.name}»? El sistema que lo use dejará de poder enviar reportes al instante. Los reportes ya enviados se conservan.`)) return;
            try {
              await revokeServiceToken(t.id);
              showToast(`Token «${t.name}» revocado.`);
              load();
            } catch (err: any) {
              showToast(err.message || 'No se pudo revocar el token.', 'error');
            }
          });
          td.append(b);
        }
        tr.append(td); tbody.append(tr);
      }
    } catch (err: any) {
      status.textContent = `Error: ${err.message}`;
      showToast(err.message, 'error');
    }
  }

  document.getElementById('btn-create-service-token')!.addEventListener('click', async () => {
    const name = nameInput.value.trim();
    if (name.length < 2) { showToast('Escribe un nombre para el token (mínimo 2 caracteres).', 'error'); return; }
    try {
      const r = await createServiceToken(name);
      created.replaceChildren();
      const p = document.createElement('p');
      p.textContent = 'Copia el token ahora: no se vuelve a mostrar. Guárdalo en el sistema que lo usará (variable de entorno), nunca en el código.';
      const code = document.createElement('code');
      code.textContent = r.token; code.style.userSelect = 'all'; code.style.wordBreak = 'break-all';
      created.append(p, code);
      nameInput.value = '';
      load();
    } catch (err: any) {
      showToast(err.message || 'No se pudo crear el token.', 'error');
    }
  });
  load();
}
