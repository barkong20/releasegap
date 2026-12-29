import React from 'react';
export default function Settings() {
  return React.createElement(React.Fragment,null, React.createElement('h1',null,'Settings'), React.createElement('p', {'data-testid':'settings-release'}, `Settings from release ${__RELEASE__}`));
}
