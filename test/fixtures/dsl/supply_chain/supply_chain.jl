using PySD, Unitful

function stage(; name, target = 12)
    @equations name begin
        @parameters begin
            target_inventory = target, [unit = NoUnits]
            adjustment_time = 2, [unit = u"wk"]
        end
        @variables begin
            incoming_orders(t) = 4, [unit = u"1/wk", input = true]
            shipments(t), [unit = u"1/wk", output = true]
            orders_placed(t), [unit = u"1/wk", output = true]
            inventory(t), [unit = NoUnits, nonnegative = true]
        end
        ∂t(inventory) ~ orders_placed - shipments
        inventory(t₀) ~ target_inventory
        shipments ~ incoming_orders
        orders_placed ~ max(0, incoming_orders + (target_inventory - inventory) / adjustment_time)
    end
end

retailer, wholesaler = stage(; name = :retailer), stage(; name = :wholesaler, target = 20)
connections = @equations begin
    @variables begin
        customer_orders(t), [unit = u"1/wk"]
    end
    customer_orders ~ 4 + 4 * (t ≥ 5)
    retailer.incoming_orders ~ customer_orders
    wholesaler.incoming_orders ~ retailer.orders_placed
end
supply_chain = Model(retailer, wholesaler, connections; time = 0:1:52, time_unit = u"wk")
