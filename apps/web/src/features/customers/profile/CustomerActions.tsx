import { Button, Dropdown, Modal, Space, Tooltip, message } from 'antd';
import type { MenuProps } from 'antd';
import { DownOutlined, EditOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../../auth/AuthProvider';
import { ApiError } from '../../../lib/api';
import { canCustomers } from '../../../lib/permissions';
import { useDeleteCustomer, useSetCustomerActive } from '../api';
import type { CustomerDetail } from '../types';

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');

/**
 * Header actions of the customer profile. Each action is shown only when the current role may perform it
 * (the API enforces the same rules): Edit/Deactivate/Reactivate need UPDATE, permanent delete needs DELETE (admin).
 */
export default function CustomerActions({ c }: { c: CustomerDetail }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const setActive = useSetCustomerActive(c.id);
  const del = useDeleteCustomer(c.id);

  const canUpdate = canCustomers(user?.role, 'UPDATE');
  const canDelete = canCustomers(user?.role, 'DELETE');
  const hasSales = c.sales.length > 0; // the profile returns the latest sales; any entry means "has sales"

  const deactivate = () =>
    Modal.confirm({
      title: `Deactivate ${c.fullName}?`,
      content: 'They will be hidden from customer pickers, but all their history is kept. You can reactivate them at any time.',
      okText: 'Deactivate',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await setActive.mutateAsync(false);
          message.success('Customer deactivated');
        } catch (e) {
          message.error(errorText(e));
          throw e; // keep the dialog open
        }
      },
    });

  const reactivate = async () => {
    try {
      await setActive.mutateAsync(true);
      message.success('Customer reactivated');
    } catch (e) {
      message.error(errorText(e));
    }
  };

  const remove = () =>
    Modal.confirm({
      title: `Permanently delete ${c.fullName}?`,
      content:
        'This removes the customer together with their inquiries, support cases, notifications, Telegram link and message history. It cannot be undone. Customers with sales cannot be deleted; deactivate them instead.',
      okText: 'Delete permanently',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await del.mutateAsync();
          message.success('Customer deleted');
          navigate('/customers', { replace: true });
        } catch (e) {
          message.error(errorText(e)); // e.g. 409: the customer has sales
          throw e;
        }
      },
    });

  const items: MenuProps['items'] = [
    ...(canUpdate && c.isActive ? [{ key: 'deactivate', label: 'Deactivate customer', onClick: deactivate }] : []),
    ...(canUpdate && !c.isActive ? [{ key: 'reactivate', label: 'Reactivate customer', onClick: reactivate }] : []),
    ...(canDelete
      ? [
          { type: 'divider' as const },
          {
            key: 'delete',
            danger: true,
            disabled: hasSales,
            label: hasSales ? (
              <Tooltip title="This customer has sales and cannot be deleted. Deactivate them instead.">Delete permanently</Tooltip>
            ) : (
              'Delete permanently'
            ),
            onClick: remove,
          },
        ]
      : []),
  ];

  return (
    <>
      <Space wrap>
        <Button onClick={() => navigate('/customers')}>Back</Button>
        {canUpdate && (
          <Button type="primary" icon={<EditOutlined />} onClick={() => navigate(`/customers/${c.id}/edit`)}>
            Edit
          </Button>
        )}
        {items.length > 0 && (
          <Dropdown menu={{ items }} trigger={['click']}>
            <Button loading={setActive.isPending || del.isPending}>
              More <DownOutlined />
            </Button>
          </Dropdown>
        )}
      </Space>
    </>
  );
}
