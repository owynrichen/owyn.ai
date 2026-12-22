import './styles.css';
import { initApp } from './App';
import { initGuard } from './guard';

const mount = document.getElementById('app')!;
initApp(mount);
initGuard();
