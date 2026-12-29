import React from 'react';
import { createRoot } from 'react-dom/client';
import { createRootRoute, createRoute, createRouter, RouterProvider, Outlet, Link, lazyRouteComponent } from '@tanstack/react-router';

const h = React.createElement;
const rootRoute = createRootRoute({ component: () => h(React.Fragment, null,
  h('header', null, h('span', {'data-testid':'release'}, `Release ${__RELEASE__}`), h('span', { className:'badge' }, __TOOLCHAIN__)),
  h('nav', { 'aria-label': 'Navigation' }, h(Link, { to: '/', preload: false }, 'Home'), h(Link, { to: '/settings', preload: false }, 'Settings')),
  h('main', null, h(Outlet))
) });
const home = createRoute({ getParentRoute: () => rootRoute, path: '/', component: () => h(React.Fragment, null,
  h('h1', null, 'Home'), h('p', null, 'The settings route has not been downloaded yet.'), h('p', {className:'muted'}, 'Keep this browser tab open while a new release is served.')) });
const settings = createRoute({ getParentRoute: () => rootRoute, path: '/settings', component: lazyRouteComponent(() => import(/* webpackChunkName: "settings" */ './settings.js')),
  errorComponent: ({ error }) => h('section', {role:'alert'}, h('h1', null, 'Settings failed to load'), h('p', { 'data-testid':'error-name' }, error.name), h('p',{ 'data-testid':'error-message' }, error.message), h('p',null,'A manual reload is required.')) });
const router = createRouter({ routeTree: rootRoute.addChildren([home, settings]), defaultPreload: false });
createRoot(document.getElementById('app')).render(h(RouterProvider, {router}));
