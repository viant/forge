import React from 'react';
import Icon from '../Icon.jsx';
import Typography from '../Typography.jsx';
import './List.css';

/**
 * Flat, quiet list of selectable rows. Rows separate by spacing and a hover
 * surface, not by rules. Each row is one native control (button or link).
 */
export default function List({children, className = '', ...rest}) {
  return <ul className={['forge-list', className].filter(Boolean).join(' ')} {...rest}>{children}</ul>;
}

export function ListItem({
  as = 'button',
  title,
  titleRole = 'label',
  description,
  meta,
  trailing,
  trailingIcon,
  className = '',
  ...rest
}) {
  const Element = as === 'a' ? 'a' : 'button';
  const elementProps = Element === 'button' ? {type: 'button'} : {};
  const trailingContent = trailing ?? (trailingIcon ? <Icon name={trailingIcon}/> : null);
  return <li className="forge-list-item">
    <Element className={['forge-list-item__row', className].filter(Boolean).join(' ')} {...elementProps} {...rest}>
      <span className="forge-list-item__body">
        <Typography as="span" typeRole={titleRole} className="forge-list-item__title">{title}</Typography>
        {description ? <Typography as="span" typeRole="small" className="forge-list-item__description">{description}</Typography> : null}
        {meta ? <Typography as="span" typeRole="caption" className="forge-list-item__meta">{meta}</Typography> : null}
      </span>
      {trailingContent ? <span className="forge-list-item__trailing">{trailingContent}</span> : null}
    </Element>
  </li>;
}
