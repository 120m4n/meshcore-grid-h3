import { initReports } from './admin/reports.ts';
import { initCells } from './admin/cells.ts';
import { initInviteCodes } from './admin/inviteCodes.ts';
import { initImports } from './admin/imports.ts';
import { initUsers } from './admin/users.ts';
import { initServiceTokens } from './admin/serviceTokens.ts';

const token = localStorage.getItem('token');
const role = localStorage.getItem('role');
if (!token || role !== 'admin') {
  window.location.href = '/';
}

initReports();
initCells();
initInviteCodes();
initImports();
initUsers();
initServiceTokens();
