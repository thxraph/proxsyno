import { createBrowserRouter } from 'react-router-dom';
import { Login } from './pages/Login';
import { Desktop } from './components/desktop/Desktop';
import { Restarting } from './pages/Restarting';

// /login and /restarting (shown while the host reboots) are the standalone routes. Every other path renders the
// auth-guarded Desktop; feature "pages" are apps opened as windows, not routes.
export const router = createBrowserRouter([
  {
    path: '/login',
    element: <Login />,
  },
  {
    path: '/restarting',
    element: <Restarting />,
  },
  {
    path: '*',
    element: <Desktop />,
  },
]);
