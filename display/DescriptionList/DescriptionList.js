import Symbiote from '@symbiotejs/symbiote';
import { slotProcessor } from '@symbiotejs/symbiote/core/slotProcessor.js';
import { descriptionListTemplate, descriptionItemTemplate } from './DescriptionList.tpl.js';
import css from './DescriptionList.css.js';

export class DescriptionList extends Symbiote {
  connectedCallback() {
    super.connectedCallback?.();
    if (!this.hasAttribute('role')) {
      this.setAttribute('role', 'list');
    }
  }
}

DescriptionList.template = descriptionListTemplate;
DescriptionList.rootStyles = css;
DescriptionList.reg('sn-description-list');

export class DescriptionItem extends Symbiote {
  static observedAttributes = ['label'];

  init$ = {
    label: '',
  };

  constructor() {
    super();
    this.templateProcessors.add(slotProcessor);
  }

  attributeChangedCallback(name, oldValue, newValue) {
    if (oldValue === newValue) return;
    if (name === 'label') {
      // The `$` setter registers the key before connection, so parser-created items keep their label.
      this.$ = {
        label: newValue || '',
      };
    } else {
      super.attributeChangedCallback?.(name, oldValue, newValue);
    }
  }
}

DescriptionItem.template = descriptionItemTemplate;
DescriptionItem.reg('sn-description-item');

export default DescriptionList;
