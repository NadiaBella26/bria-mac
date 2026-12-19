'use strict';

const closeButton = document.getElementById('closeAbout');
if (closeButton) {
  closeButton.addEventListener('click', () => window.close());
}
